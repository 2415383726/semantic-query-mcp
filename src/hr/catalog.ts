import { DatabaseSync } from "node:sqlite";
import type { PublishedMetric, PublishedRelation } from "./relations.js";

export const DEPARTMENT_COLUMN = "DEPT_ID";

export interface BusinessMetadata {
  aliases?: string[];
}
export interface FieldMetadata extends BusinessMetadata {
  unit?: string;
  businessType?: string;
  valueLabels?: Record<string, string>;
}
export interface PublishedField extends FieldMetadata {
  id: string;
  name: string;
  label: string;
  description: string;
  descriptionOverride?: string;
  dataType: string;
  filterValues: boolean;
}

export interface PublishedDataset extends BusinessMetadata {
  personField?: string;
  grainType?: "person" | "record" | "reference";
  id: string;
  schema: string;
  name: string;
  label: string;
  description: string;
  descriptionOverride?: string;
  scope: "department" | "shared";
  grain: string;
  sortFields: string[];
  fields: PublishedField[];
  metrics?: PublishedMetric[];
}

export interface RoleGrant {
  datasetId: string;
  fieldIds: string[];
}

export class Catalog {
  readonly database: DatabaseSync;

  constructor(filename: string) {
    this.database = new DatabaseSync(filename);
    this.database.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS published_datasets (
        id TEXT PRIMARY KEY,
        publication TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS published_relations (
        id TEXT PRIMARY KEY,
        from_dataset TEXT NOT NULL REFERENCES published_datasets(id) ON DELETE CASCADE,
        to_dataset TEXT NOT NULL REFERENCES published_datasets(id) ON DELETE CASCADE,
        definition TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS published_metrics (
        id TEXT NOT NULL,
        dataset_id TEXT NOT NULL REFERENCES published_datasets(id) ON DELETE CASCADE,
        definition TEXT NOT NULL,
        PRIMARY KEY (dataset_id, id)
      );
      CREATE TABLE IF NOT EXISTS role_grants (
        role_id TEXT NOT NULL,
        dataset_id TEXT NOT NULL REFERENCES published_datasets(id) ON DELETE CASCADE,
        field_ids TEXT NOT NULL,
        PRIMARY KEY (role_id, dataset_id)
      );
    `);
  }

  datasets(): PublishedDataset[] {
    return this.database.prepare("SELECT publication FROM published_datasets ORDER BY id")
      .all().map((row) => JSON.parse(String(row.publication)) as PublishedDataset);
  }

  findDataset(id: string): PublishedDataset | undefined {
    const row = this.database.prepare("SELECT publication FROM published_datasets WHERE id = ?").get(id);
    return row && JSON.parse(String(row.publication)) as PublishedDataset;
  }

  saveDataset(dataset: PublishedDataset): void {
    this.transaction(() => {
      this.database.prepare(`
        INSERT INTO published_datasets (id, publication) VALUES (?, ?)
        ON CONFLICT(id) DO UPDATE SET publication = excluded.publication
      `).run(dataset.id, JSON.stringify(dataset));
      // Prune disabled fields from existing grants so re-publishing a field
      // cannot silently restore an older grant.
      const fieldIds = new Set(dataset.fields.map((field) => field.id));
      const update = this.database.prepare("UPDATE role_grants SET field_ids = ? WHERE role_id = ? AND dataset_id = ?");
      for (const row of this.database.prepare("SELECT role_id, field_ids FROM role_grants WHERE dataset_id = ?").all(dataset.id)) {
        const allowed = (JSON.parse(String(row.field_ids)) as string[]).filter((id) => fieldIds.has(id));
        update.run(JSON.stringify(allowed), String(row.role_id), dataset.id);
      }
    });
  }

  removeDataset(id: string): void {
    this.database.prepare("DELETE FROM published_datasets WHERE id = ?").run(id);
  }

  grants(roleId: string): RoleGrant[] {
    return this.database.prepare("SELECT dataset_id, field_ids FROM role_grants WHERE role_id = ? ORDER BY dataset_id")
      .all(roleId).map((row) => ({ datasetId: String(row.dataset_id), fieldIds: JSON.parse(String(row.field_ids)) as string[] }));
  }

  replaceGrants(roleId: string, grants: readonly RoleGrant[]): void {
    const add = this.database.prepare("INSERT INTO role_grants (role_id, dataset_id, field_ids) VALUES (?, ?, ?)");
    this.transaction(() => {
      this.database.prepare("DELETE FROM role_grants WHERE role_id = ?").run(roleId);
      for (const grant of grants) add.run(roleId, grant.datasetId, JSON.stringify(grant.fieldIds));
    });
  }

  relations(): PublishedRelation[] {
    return this.database.prepare("SELECT definition FROM published_relations ORDER BY id")
      .all().map(({ definition }) => JSON.parse(String(definition)) as PublishedRelation);
  }

  saveRelation(relation: PublishedRelation): void {
    this.database.prepare(`
      INSERT INTO published_relations (id, from_dataset, to_dataset, definition) VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET from_dataset = excluded.from_dataset, to_dataset = excluded.to_dataset,
        definition = excluded.definition
    `).run(relation.id, relation.fromDataset, relation.toDataset, JSON.stringify(relation));
  }

  removeRelation(id: string): void {
    this.database.prepare("DELETE FROM published_relations WHERE id = ?").run(id);
  }

  metrics(): PublishedMetric[] {
    return this.database.prepare("SELECT definition FROM published_metrics ORDER BY dataset_id, id")
      .all().map(({ definition }) => JSON.parse(String(definition)) as PublishedMetric);
  }

  saveMetric(metric: PublishedMetric): void {
    this.database.prepare(`
      INSERT INTO published_metrics (id, dataset_id, definition) VALUES (?, ?, ?)
      ON CONFLICT(dataset_id, id) DO UPDATE SET definition = excluded.definition
    `).run(metric.id, metric.datasetId, JSON.stringify(metric));
  }

  removeMetric(datasetId: string, id: string): void {
    this.database.prepare("DELETE FROM published_metrics WHERE dataset_id = ? AND id = ?").run(datasetId, id);
  }

  close(): void {
    this.database.close();
  }

  private transaction(work: () => void): void {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      work();
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }
}
