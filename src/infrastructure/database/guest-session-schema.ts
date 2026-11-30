import Database from 'better-sqlite3';
import { DomainError } from '@/domain/errors';
import { usersTargetSchema } from './schema.server';

type SchemaObject = { name: string; type: string; sql: string | null };
const query = "SELECT name,type,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND (tbl_name='guest_sessions' OR name LIKE 'guest_sessions_%') ORDER BY name";
const normalize = (rows: SchemaObject[]) => JSON.stringify(rows.map(row => ({ ...row, sql: row.sql?.replace(/\s+/g, ' ').trim() })));
let expected: string | undefined;
export function assertGuestSessionSchema(db: Database.Database) {
  if (!expected) {
    const target = new Database(':memory:');
    try { target.exec(usersTargetSchema); expected = normalize(target.prepare(query).all() as SchemaObject[]); }
    finally { target.close(); }
  }
  if (normalize(db.prepare(query).all() as SchemaObject[]) !== expected) {
    throw new DomainError('SCHEMA_INCOMPATIBLE', '独立访客会话表尚未升级；原会话未改动，请单独确认新增 guest_sessions 的数据库升级', 409, true);
  }
}
