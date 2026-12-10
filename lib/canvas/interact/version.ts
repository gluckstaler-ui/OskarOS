// The converter's version (walk, capture and builder together): marked on a copy's screens (`oskar.proto`) and on
// each measurement. A cached measurement of an older one is not built from (its shape may differ); a COPY is never
// made again for it — a page is measured once (Ralph, 10 Dec 2026). Bump it with every change to what is recorded.
export const PROTO_VERSION = '39'
