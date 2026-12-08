import { mount } from '../shared/mount';
import { App, WizardApi } from './App';

declare function acquireVsCodeApi(): WizardApi;

mount(<App api={acquireVsCodeApi()} />);
