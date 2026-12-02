import createRevolveWorker from './client.mjs';

const proof = window.revolveProof = createRevolveWorker();
window.addEventListener('pagehide', () => proof.close(), { once: true });

const form = document.querySelector('form');
const submit = form.querySelector('button');
const status = document.querySelector('#status');
const measurements = document.querySelector('#measurements');
const format = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 12 });

form.addEventListener('submit', async event => {
  event.preventDefault();
  submit.disabled = true;
  measurements.hidden = true;
  status.textContent = 'Revolving profile…';
  try {
    const input = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, Number(value)]));
    const { innerRadius, outerRadius, height, angleDegrees } = input;
    const midpoint = angleDegrees * Math.PI / 360;
    const midwall = (innerRadius + outerRadius) / 2;
    const result = await proof.revolve({
      ...input,
      probes: [[0, 0, height / 2], [midwall * Math.cos(midpoint), midwall * Math.sin(midpoint), height / 2]],
    });
    const rows = [
      ['Volume (mm³)', format.format(result.volume)],
      ['Surface area (mm²)', format.format(result.surfaceArea)],
      ['Center of mass (X, Y, Z in mm)', result.centerOfMass.map(format.format).join(', ')],
      ['Solids', result.solidCount],
      ['Faces', result.faceCount],
      ['Axis midpoint', result.containsPoints[0] ? 'Inside' : 'Outside'],
      ['Midwall probe', result.containsPoints[1] ? 'Inside' : 'Outside'],
    ];
    measurements.replaceChildren(...rows.flatMap(([label, value]) => {
      const term = document.createElement('dt');
      const description = document.createElement('dd');
      term.textContent = label;
      description.textContent = value;
      return [term, description];
    }));
    measurements.hidden = false;
    status.textContent = 'OCCT produced a valid solid.';
  } catch (error) {
    status.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});
