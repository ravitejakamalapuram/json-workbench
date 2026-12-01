// The mockup's order before and after (frame c2): a status change, a changed
// and a removed customer field, a price written 79.0 then 79, and an appended item.
export const LEFT = `{"id":48213,"status":"paid","customer":{"name":"Ada Lovelace","email":"ada@example.com","tier":null},"items":[{"sku":"KB-104","price":79.0,"qty":1},{"sku":"MS-2","price":9.5,"qty":2},{"sku":"HD-900","price":41.4,"qty":1}],"payload":"x","token":"t","total":"129.90"}`;
export const RIGHT = `{"id":48213,"status":"refunded","customer":{"name":"Ada Lovelace","email":"ada@lovelace.dev"},"items":[{"sku":"KB-104","price":79,"qty":1},{"sku":"MS-2","price":9.5,"qty":2},{"sku":"HD-900","price":41.4,"qty":1},{"sku":"GC-010","price":25,"qty":1}],"payload":"x","token":"t","total":"129.90"}`;
