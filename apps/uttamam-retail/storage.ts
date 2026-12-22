import Storage from 'expo-sqlite/kv-store';

const KEY = 'uttamam-retail-v1';
export const readRetail = () => Storage.getItemSync(KEY);
export const writeRetail = (value: string) => Storage.setItemSync(KEY, value);
