import { mount } from '../shared/mount';
import { App, EditorConfigApi } from './App';

declare function acquireVsCodeApi(): EditorConfigApi;

mount(<App api={acquireVsCodeApi()} />);
