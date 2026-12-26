import Storage from 'expo-sqlite/kv-store';

const KEY = 'uttamam-retail-v3'; // v1, v2 were test versions nobody used
export const read = () => Storage.getItemSync(KEY);
export const write = (value: string) => Storage.setItemSync(KEY, value);
