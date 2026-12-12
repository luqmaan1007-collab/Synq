/** Encrypted IndexedDB queue. The wrapping key must be provisioned from a platform keystore. */
export declare class SynqVault {
    private name;
    private db?;
    constructor(name?: string);
    open(): Promise<this>;
    put(id: string, plain: Uint8Array, key: CryptoKey): Promise<void>;
    get(id: string, key: CryptoKey): Promise<Uint8Array<ArrayBuffer> | null>;
    delete(id: string): Promise<void>;
    private tx;
}
