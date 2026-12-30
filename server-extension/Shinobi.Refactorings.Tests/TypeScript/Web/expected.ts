/** A customer of the shop. */
export interface Customer {
  /** Set by the database. */
  readonly id: string;
  name: string;
  email: string | null;
  age: number | null;
  createdAt: string;
  birthday: string;
  balance: number;
  isActive: boolean;
  homeAddress: Address;
  orders: Order[];
  points: Record<string, number>;
  tags: (string | null)[];
  status: Status;
  readonly fullName: string;
  'e-mail_verified': boolean;
  nickname?: string;
  avatar: string;
  urlCount: number;
}

export interface Address {
  readonly street: string;
  readonly city: string;
  readonly zip: string | null;
}

export enum Status {
  Active = 0,
  Suspended = 5,
  Closed = 6,
}

export type Channel = 'Web' | 'Phone';

export interface Entity {
  version: number;
}

export interface Order extends Entity {
  number: number;
  channel: Channel;
  status: 'Active' | 'Suspended' | 'Closed';
  total: Money;
  lines: Page<Line>;
  duration: string;
  shippedAt: string | null;
}

export interface Money {
  readonly amount: number;
  readonly currency: string;
}

export interface Page<T> {
  items: T[];
  total: number;
  first: T | null;
}

export interface Line {
  readonly product: string;
  readonly quantity: number;
}

export interface INamed {
  readonly name: string;
}
