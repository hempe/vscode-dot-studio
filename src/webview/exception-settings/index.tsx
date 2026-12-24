import { mount } from '../shared/mount';
import { App, ExceptionSettingsApi } from './App';

declare function acquireVsCodeApi(): ExceptionSettingsApi;

mount(<App api={acquireVsCodeApi()} />);
