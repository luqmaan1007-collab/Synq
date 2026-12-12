import { seal, openSealed } from './identity.js';
/** Encrypted IndexedDB queue. The wrapping key must be provisioned from a platform keystore. */
export class SynqVault {
    name;
    db;
    constructor(name = 'synq-vault-v1') {
        this.name = name;
    }
    async open() { this.db = await new Promise((resolve, reject) => { const r = indexedDB.open(this.name, 1); r.onupgradeneeded = () => r.result.createObjectStore('records', { keyPath: 'id' }); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }); return this; }
    async put(id, plain, key) { if (!this.db)
        throw Error('Vault not open'); const box = await seal(key, plain, new TextEncoder().encode(id)); await this.tx('readwrite', s => s.put({ id, nonce: Array.from(box.nonce), ciphertext: Array.from(box.ciphertext), savedAt: Date.now() })); }
    async get(id, key) { if (!this.db)
        throw Error('Vault not open'); const row = await this.tx('readonly', s => s.get(id)); if (!row)
        return null; return openSealed(key, new Uint8Array(row.nonce), new Uint8Array(row.ciphertext), new TextEncoder().encode(id)); }
    async delete(id) { if (!this.db)
        throw Error('Vault not open'); await this.tx('readwrite', s => s.delete(id)); }
    tx(mode, run) { return new Promise((resolve, reject) => { const tx = this.db.transaction('records', mode); const req = run(tx.objectStore('records')); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); tx.onabort = () => reject(tx.error); }); }
}
