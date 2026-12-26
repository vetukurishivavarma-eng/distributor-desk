const KEY = 'uttamam-retail-v3';
export const read = () => localStorage.getItem(KEY);
export const write = (value: string) => localStorage.setItem(KEY, value);
