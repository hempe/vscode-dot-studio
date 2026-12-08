import { mount } from '../shared/mount';
import { App, ErrorListApi } from './App';

declare function acquireVsCodeApi(): ErrorListApi;

mount(<App api={acquireVsCodeApi()} />);
