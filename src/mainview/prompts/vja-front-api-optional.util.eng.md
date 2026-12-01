vja.util.readClipboard: { args: [], return: "Promise<string|null>", desc: "Reads text from the clipboard. Returns null if it cannot be read. For a table copied from Excel, pass the result to vja.io.parseTsv." }
vja.util.today: { args: [], return: "string", desc: "Returns current date in YYYY-MM-DD format." }
vja.util.formatDate: { args: [date:any, format?:string], return: "string", desc: "Formats Date object or string (default: YYYY-MM-DD)." }
vja.util.formatNumber: { args: [n:number, decimals?:number], return: "string", desc: "Formats number with thousands separators." }
