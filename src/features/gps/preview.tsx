import { createRoot } from 'react-dom/client';
import '@styles/index.css';
import GpsWorkspace from './GpsWorkspace';

createRoot(document.getElementById('root')!).render(
  <GpsWorkspace owner="field-test" enabled authorized={() => true} />
);
