import { mount } from '../shared/mount';
import { App, ReverseEngineerApi } from './App';

declare function acquireVsCodeApi(): ReverseEngineerApi;

mount(<App api={acquireVsCodeApi()} />);
