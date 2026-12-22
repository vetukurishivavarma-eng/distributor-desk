const KEY = 'uttamam-retail-v1';
export const readRetail = () => localStorage.getItem(KEY);
export const writeRetail = (value: string) => localStorage.setItem(KEY, value);
