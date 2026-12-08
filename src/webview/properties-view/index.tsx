import { mount } from '../shared/mount';
import { App, ProjectPropertiesApi } from './App';

declare function acquireVsCodeApi(): ProjectPropertiesApi;

mount(<App api={acquireVsCodeApi()} />);
