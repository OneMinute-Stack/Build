import type { ModelChoice } from '../../services/designAI/modelChoice';
import { estimate, meshConnectionRequired } from '../../services/designAI/meshy';
import './DesignModelPicker.css';

export default function DesignModelPicker({ workspace, question }: { workspace: string; question: ModelChoice }) {
  const { name, image, error } = question;
  const connect = error === meshConnectionRequired;

  return <section className="model-choice" aria-label="Meshy permission">
    <img src={image} alt={name + ' crop'} />
    <div className="model-details">
      <strong>Send {name} to Meshy for 3D?</strong>
      <p>Only this crop will be shared. About {estimate} credits and one download.</p>
      {error && <p role="alert">{error}</p>}
    </div>
    <div className="model-actions">
      <button type="button" onClick={question.useSvg}>Use SVG</button>
      <button type="button" className="model-continue" onClick={() => question.approve(workspace, connect)}>{connect ? 'Connect Meshy' : error ? 'Retry' : 'Allow'}</button>
    </div>
  </section>;
}
