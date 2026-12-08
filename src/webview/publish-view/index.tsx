import { mount } from '../shared/mount';
import { App, PublishApi } from './App';

declare function acquireVsCodeApi(): PublishApi;

mount(<App api={acquireVsCodeApi()} />);
