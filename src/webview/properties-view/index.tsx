import { createRoot } from 'react-dom/client';
import { App, ProjectPropertiesApi } from './App';

declare function acquireVsCodeApi(): ProjectPropertiesApi;

const container = document.getElementById('root');
if (container) {
    createRoot(container).render(<App api={acquireVsCodeApi()} />);
}
