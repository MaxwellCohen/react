import {createRoot} from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

// No StrictMode: double-mounting would inflate the request counter and obscure
// the reuse behavior this fixture is meant to show.
createRoot(document.getElementById('root')).render(<App />);
