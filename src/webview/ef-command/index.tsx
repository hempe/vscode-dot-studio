import { mount } from '../shared/mount';
import { App, EfFormApi } from './App';

declare function acquireVsCodeApi(): EfFormApi;

mount(<App api={acquireVsCodeApi()} />);
