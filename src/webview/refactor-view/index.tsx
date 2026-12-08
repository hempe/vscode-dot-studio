import { mount } from '../shared/mount';
import { App, RefactorApi } from './App';

declare function acquireVsCodeApi(): RefactorApi;

mount(<App api={acquireVsCodeApi()} />);
