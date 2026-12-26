import Storage from 'expo-sqlite/kv-store';

const KEY = 'uttamam-retail-v2'; // v1 was the 0.1.0 test version, never on the server: left alone
export const read = () => Storage.getItemSync(KEY);
export const write = (value: string) => Storage.setItemSync(KEY, value);
