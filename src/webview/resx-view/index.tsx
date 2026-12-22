import { mount } from '../shared/mount';
import { App, ResxApi } from './App';

declare function acquireVsCodeApi(): ResxApi;

mount(<App api={acquireVsCodeApi()} />);
