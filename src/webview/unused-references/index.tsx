import { mount } from '../shared/mount';
import { App, UnusedReferencesApi } from './App';

declare function acquireVsCodeApi(): UnusedReferencesApi;

mount(<App api={acquireVsCodeApi()} />);
