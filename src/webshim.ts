// Website only: React Native's Alert does nothing in a browser, but the app asks "Delete?", "Cancel order?" etc. through it.
// Map it to the browser's own dialogs: one button = a message, two = OK/Cancel, more = asked one by one.
import { Alert, Platform } from 'react-native';

if (Platform.OS === 'web' && typeof window !== 'undefined') {
  document.body.style.backgroundColor = '#F6F1E7'; // the sides around the centred app on a big screen
  document.title = 'Distributor Desk';
  Alert.alert = (title, message, buttons) => {
    const text = [title, message].filter(Boolean).join('\n\n');
    const bs = buttons ?? [];
    if (bs.length <= 1) { window.alert(text); bs[0]?.onPress?.(); return; }
    const cancel = bs.find((b) => b.style === 'cancel');
    const actions = bs.filter((b) => b !== cancel);
    if (actions.length === 1) { if (window.confirm(`${text}\n\nOK = ${actions[0].text}`)) actions[0].onPress?.(); else cancel?.onPress?.(); return; }
    for (const b of actions) if (window.confirm(`${text}\n\n${b.text}?`)) { b.onPress?.(); return; }
    cancel?.onPress?.();
  };
}
