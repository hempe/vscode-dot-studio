import { mount } from '../shared/mount';
import { App, FilePropertiesApi } from './App';

declare function acquireVsCodeApi(): FilePropertiesApi;

mount(<App api={acquireVsCodeApi()} />);
