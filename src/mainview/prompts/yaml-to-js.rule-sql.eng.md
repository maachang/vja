## SQL
- Placeholders (?) are mandatory for all variable inputs to prevent SQL injection, using sqlite3-executable SQL.
- For LIKE searches, concatenate '%' wildcards on the JS variable side — NEVER put '?' inside quotes (e.g. LIKE '%?%' is STRICTLY PROHIBITED). Example: {{likeExample}}
- NEVER embed a data VALUE into the SQL string via a template literal (`${...}`) — any value (search text, numbers, IDs, JSON.stringify() results, etc.) must always go through the `?` placeholder and params array. Example: {{declKw}} sql = 'SELECT * FROM users WHERE name = ?'; await vja.db.query(sql, [name]); (i.e. NEVER `WHERE name = ${name}`)
  - Exception: embedding a column/table NAME (an identifier, not a data value) via template literal is acceptable when it comes from a controlled source (e.g. a dropdown of known column names) — e.g. `SELECT * FROM t WHERE ${columnName} = ?` — as long as the actual searched value still goes through `?`.

