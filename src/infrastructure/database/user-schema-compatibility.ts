import Database from 'better-sqlite3';

export function matchesUserSchema(db: Database.Database, schema: string): boolean {
  const expected = new Database(':memory:');
  try {
    expected.exec(schema);
    const query = "SELECT name,type,sql FROM sqlite_master WHERE tbl_name='users' AND name NOT LIKE 'sqlite_%' ORDER BY name";
    const normalize = (value: unknown) => JSON.stringify(value).replace(/\\n|\\r|\\t| +/g, ' ');
    return normalize(db.prepare(query).all()) === normalize(expected.prepare(query).all());
  } catch { return false; }
  finally { expected.close(); }
}
