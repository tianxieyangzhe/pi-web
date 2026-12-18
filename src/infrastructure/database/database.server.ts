import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { DomainError } from "@/domain/errors";
import {matchesTargetSchema} from './schema-compatibility';
import { targetSchema, imageTargetSchema, previousImageTargetSchema, usersSchema, usersTargetSchema } from "./schema.server";
import { matchesUserSchema } from './user-schema-compatibility';
import { initializeAdmin } from './user-repository';
const building = process.env.NEXT_PHASE === "phase-production-build";
const defaultPath = path.resolve(process.cwd(), ".data", "ai-workspace-v5.sqlite");
const configuredPath = process.env.AI_WORKSPACE_DB_PATH;
const databasePath = path.resolve(configuredPath || defaultPath);
if (!building && configuredPath && databasePath !== defaultPath) throw new DomainError("SCHEMA_INCOMPATIBLE", "数据库文件固定为 .data/ai-workspace-v5.sqlite。", 409, true);
const exists = !building && fs.existsSync(databasePath);
let compatible = !exists;
if (exists) {
  const inspection = new Database(databasePath, { readonly: true, fileMustExist: true });
  compatible=matchesTargetSchema(inspection,targetSchema,true)||matchesTargetSchema(inspection,imageTargetSchema,true)||matchesTargetSchema(inspection,previousImageTargetSchema,true);
  inspection.close();
}
if (!building && !exists) fs.mkdirSync(path.dirname(databasePath), { recursive: true });
export const database = new Database(building ? ":memory:" : databasePath, { readonly: !compatible });
export const schemaCompatible = compatible;
export function assertSchemaCompatible() {
  if (!schemaCompatible) throw new DomainError("SCHEMA_INCOMPATIBLE", "历史数据库尚未采用助手当前配置目标结构，已阻止写入；请使用单独审查并获准的迁移。", 409, true);
}
database.pragma("busy_timeout = 5000");
database.pragma("foreign_keys = ON");
if (compatible) {
  const hasTables = database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().length > 0;
  if (!hasTables) database.transaction(() => { database.exec(usersTargetSchema); initializeAdmin(database); }).immediate();
}
export const imageSchemaCompatible=compatible&&matchesTargetSchema(database,imageTargetSchema,true);
export const userSchemaCompatible=compatible&&matchesUserSchema(database,usersSchema);
export function getDatabasePath() { return databasePath; }
