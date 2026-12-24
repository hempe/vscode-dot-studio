import { mount } from '../shared/mount';
import { App, OpenApiFormApi } from './App';

declare function acquireVsCodeApi(): OpenApiFormApi;

mount(<App api={acquireVsCodeApi()} />);
