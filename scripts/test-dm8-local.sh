#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."

dm8_image="${HR_TEST_DM_IMAGE:-dm8:dm8_20250206_rev257733_x86_rh6_64}"
docker image inspect "$dm8_image" >/dev/null
corepack pnpm build

dm8_test_dir="$(mktemp -d)"
dm8_container=""
cleanup() {
  if [[ -n "$dm8_container" ]]; then docker rm -fv "$dm8_container" >/dev/null; fi
  rm -f -- "$dm8_test_dir/start.env"
  rmdir -- "$dm8_test_dir"
}
trap cleanup EXIT
umask 077

test_password() {
  node --input-type=module -e 'import { randomBytes } from "node:crypto"; process.stdout.write("Test8!" + randomBytes(12).toString("hex"));'
}

dm8_test_dba="$(test_password)"
{
  printf 'MODE=dmsingle\nINSTANCE_NAME=HRTEST\nUNICODE_FLAG=1\nCASE_SENSITIVE=1\nPAGE_SIZE=16\n'
  printf 'SYSDBA_PWD=%s\nSYSAUDITOR_PWD=%s\nDM_USER_PWD=%s\n' "$dm8_test_dba" "$(test_password)" "$(test_password)"
} > "$dm8_test_dir/start.env"

dm8_container="$(docker run -d --label hr-mcp-admin.test=dm8 --env-file "$dm8_test_dir/start.env"   --publish 127.0.0.1::5236 "$dm8_image")"
dm8_port="$(docker port "$dm8_container" 5236/tcp)"
dm8_port="${dm8_port##*:}"

# The driver can wait indefinitely when the listener accepts connections before
# the instance finishes opening, so gate on the server's own ready message.
dm8_ready=""
for _ in $(seq 1 120); do
  dm8_logs="$(docker logs "$dm8_container" 2>&1 || true)"
  if [[ "$dm8_logs" == *"SYSTEM IS READY"* ]]; then dm8_ready=1; break; fi
  if [[ "$(docker inspect -f '{{.State.Running}}' "$dm8_container")" != "true" ]]; then break; fi
  sleep 1
done
if [[ -z "$dm8_ready" ]]; then
  printf '%s\n' "$dm8_logs" | tail -20 >&2
  echo "Local DM8 did not become ready in time" >&2
  exit 1
fi

dm8_reader_pwd="$(test_password)"
dm8_node_options="${HR_TEST_DM_NODE_OPTIONS:---openssl-legacy-provider}"

HR_TEST_DBA_PASSWORD="$dm8_test_dba" DM_PASSWORD="$dm8_reader_pwd" DM_PORT="$dm8_port"   NODE_OPTIONS="$dm8_node_options" node --input-type=module <<'JS'
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import dmdb from "dmdb";

const options = new URLSearchParams({ user: "SYSDBA", password: process.env.HR_TEST_DBA_PASSWORD });
const deadline = Date.now() + 90_000;
function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("connection attempt timed out")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
let pool;
while (!pool && Date.now() < deadline) {
  try {
    pool = await withTimeout(dmdb.createPool({
      connectString: "dm://127.0.0.1:" + process.env.DM_PORT + "?" + options,
      poolMin: 1, poolMax: 1, poolAlias: "fixture", connectTimeout: 5000,
    }), 10_000);
  } catch {
    await delay(1000);
  }
}
if (!pool) throw new Error("Local DM8 did not start in time");
const connection = await pool.getConnection();
try {
  const password = () => "Test8!" + randomBytes(12).toString("hex");
  for (const [name, secret] of [["HR_FIX", password()], ["AUTH_FIX", password()], ["HR_READER", process.env.DM_PASSWORD]]) {
    await connection.execute('CREATE USER ' + name + ' IDENTIFIED BY "' + secret + '"');
  }
  await connection.execute("GRANT CREATE SESSION TO HR_READER");
  const source = await readFile("tests/fixtures/hr-dm8.sql", "utf8");
  const statements = source.replace(/^--.*$/gmu, "").split(";").map((statement) => statement.trim()).filter(Boolean);
  for (const statement of statements) await connection.execute(statement);
  await connection.commit();
  console.info("Prepared DM8 HR and authorization fixtures");
} catch (error) {
  throw new Error("Could not prepare DM8 fixture (driver code " + (error?.errCode ?? "unknown") + ")");
} finally {
  await connection.close();
  await pool.close();
}
JS

HR_DM8_E2E=1 DM_HOST=127.0.0.1 DM_PORT="$dm8_port" DM_USER=HR_READER DM_PASSWORD="$dm8_reader_pwd"   DM_BUSINESS_SCHEMA=HR_FIX DM_PERMISSION_SCHEMA=AUTH_FIX NODE_OPTIONS="$dm8_node_options"   node --test tests/hr-dm8-e2e.test.js
