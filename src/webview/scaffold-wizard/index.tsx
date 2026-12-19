import { mount } from '../shared/mount';
import { App, ScaffoldApi } from './App';

declare function acquireVsCodeApi(): ScaffoldApi;

mount(<App api={acquireVsCodeApi()} />);
