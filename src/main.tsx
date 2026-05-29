import { render } from 'preact';
import { App } from './ui/App';
import './ui/styles.css';

const mountNode = document.getElementById('app');

if (!mountNode) {
  throw new Error('No se encontro el nodo de montaje #app en index.html');
}

render(<App />, mountNode);
