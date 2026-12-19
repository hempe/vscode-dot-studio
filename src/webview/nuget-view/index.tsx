import { mount } from '../shared/mount';
import { App } from './App';
import { ToolsApp } from './ToolsApp';

// Manage .NET Tools runs in this bundle too: the lists and details are the NuGet manager's
mount(document.getElementById('root')?.dataset.view === 'tools' ? <ToolsApp /> : <App />);
