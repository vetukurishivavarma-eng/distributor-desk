import { useCallback } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import * as db from '../db';

/**
 * The final shelf count is the closing stock. Whenever this screen is opened, a day whose closing moved away from its final count
 * (something was entered for that day after the count) is put back to the count, silently: nothing extra to read.
 */
export default function FinalCountGap({ day }: { day: number; label?: 'closing' | 'opening' }) {
  useFocusEffect(useCallback(() => { try { db.alignFinalCount(day); } catch { /* not ops / nothing to do */ } }, [day]));
  return null;
}
