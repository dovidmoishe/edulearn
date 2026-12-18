// Jest stand-in for paj_ramp, which ships ES modules only. Node loads the real
// package at runtime; Jest's CommonJS loader cannot. Enum values match 1.4.2.
export enum TransactionStatus {
  INIT = 'INIT',
  PAID = 'PAID',
  COMPLETED = 'COMPLETED',
}
export enum TransactionType {
  onRamp = 'ON_RAMP',
  offRamp = 'OFF_RAMP',
}
export enum Currency {
  NGN = 'NGN',
  GHS = 'GHS',
  TZS = 'TZS',
  KES = 'KES',
  ZAR = 'ZAR',
  USD = 'USD',
}
export enum RateType {
  onRamp = 'onRamp',
  offRamp = 'offRamp',
}
export enum Environment {
  Staging = 'staging',
  Production = 'production',
  Local = 'local',
}

export const initializeSDK = jest.fn();
export const initiate = jest.fn();
export const verify = jest.fn();
export const getTokenValue = jest.fn();
export const createOnrampOrder = jest.fn();
