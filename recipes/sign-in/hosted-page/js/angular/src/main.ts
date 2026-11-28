// Sign in through the hosted page of your organization, with Angular.
//
//   cd sign-in/hosted-page/js/angular && npm install && npm start
//
// Then open http://localhost:3000.
import { bootstrapApplication } from '@angular/platform-browser';
import { App } from './app/app';

bootstrapApplication(App).catch((reason) => console.error(reason));
