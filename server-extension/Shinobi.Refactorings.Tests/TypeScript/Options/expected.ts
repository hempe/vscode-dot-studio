export interface Item {
  description?: string;
  sku: string;
  color: Color;
  permissions: Permissions;
  history: Record<number, InventoryRecord>;
  location?: WarehouseItem;
  stock: number;
  [key: string]: unknown;
  note: string | null;
  owner?: string;
}

export type Color = 'darkRed' | 'sky-blue';

export type Permissions = string;

/** A change of the stock (its name is TypeScript's Record: it gets another one). */
export interface InventoryRecord {
  delta: number;
}

export interface Warehouse {
  name: string;
}

export interface WarehouseItem {
  shelf: string;
}

export interface Legacy {
  text: string;
  count?: number;
}
