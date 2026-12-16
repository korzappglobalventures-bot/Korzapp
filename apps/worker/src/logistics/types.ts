// Minimal structural types shared by the logistics consumer and jobs, so tests can pass a fake pool.
export interface Db {
  query(sql: string, params?: unknown[]): Promise<{ rows: any[]; rowCount?: number | null }>; // eslint-disable-line @typescript-eslint/no-explicit-any
}
export interface PoolLike {
  connect(): Promise<Db & { release(): void }>;
}
export interface Log {
  info(o: object, m: string): void;
  warn(o: object, m: string): void;
  error(o: object, m: string): void;
}
