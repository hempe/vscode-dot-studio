import { mount } from '../shared/mount';
import { App, OptionsApi } from './App';

declare function acquireVsCodeApi(): OptionsApi;

mount(<App api={acquireVsCodeApi()} />);
