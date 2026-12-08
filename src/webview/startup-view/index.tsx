import { mount } from '../shared/mount';
import { App, StartupProjectsApi } from './App';

declare function acquireVsCodeApi(): StartupProjectsApi;

mount(<App api={acquireVsCodeApi()} />);
