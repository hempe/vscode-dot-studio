import { mount } from '../shared/mount';
import { App, ConfigurationManagerApi } from './App';

declare function acquireVsCodeApi(): ConfigurationManagerApi;

mount(<App api={acquireVsCodeApi()} />);
