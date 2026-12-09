import { App } from "@modelcontextprotocol/ext-apps";

const result = document.getElementById("result")!;
const status = document.getElementById("status")!;
const time = document.querySelector<HTMLTimeElement>("#current-time")!;
const timeZone = document.getElementById("time-zone")!;
const app = new App({ name: "当前时间", version: "0.1.0" }, {}, { autoResize: true });

function showError() {
  result.hidden = true;
  status.textContent = "无法显示当前时间。";
  status.hidden = false;
}

app.ontoolresult = ({ structuredContent, isError }) => {
  const value = structuredContent?.time;
  const timezone = structuredContent?.timezone;
  if (isError || typeof value !== "string" || typeof timezone !== "string") {
    showError();
    return;
  }
  time.textContent = value;
  time.dateTime = value;
  timeZone.textContent = `业务时区：${timezone}`;
  status.hidden = true;
  result.hidden = false;
};

void app.connect().catch(showError);
