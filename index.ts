import { registerRootComponent } from 'expo';
import { Platform } from 'react-native';
import { ready } from './src/sqlite';
import './src/webshim'; // website: Alert -> browser dialogs (no-op on the phone)

// Phone: start at once (as before). Website: first load the SQLite engine and the copy saved in the browser; App is required
// only then, because the data layer opens the database as soon as it is imported.
if (Platform.OS === 'web') ready.then(() => registerRootComponent(require('./App').default));
else registerRootComponent(require('./App').default);
