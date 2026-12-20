import { mount } from '../shared/mount';
import { App, ServiceReferenceConfigApi } from './App';

declare function acquireVsCodeApi(): ServiceReferenceConfigApi;

mount(<App api={acquireVsCodeApi()} />);
