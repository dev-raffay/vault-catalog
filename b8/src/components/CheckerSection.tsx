import { useState } from 'react';
import { Game } from '../lib/catalog';
import { useRig } from '../lib/useRig';
import RigForm from './RigForm';
import TierResults from './TierResults';

export default function CheckerSection({ game }: { game: Game }) {
  const [rig, saveRig] = useRig();
  const [editing, setEditing] = useState(false);

  return (
    <section id="checker" className="section check-section">
      <div className="container">
        <div className="section-head">
          <div>
            <h2>Can your PC run {game.name}?</h2>
            <p className="section-sub">
              Tell us your GPU, CPU, RAM and free disk space. We test them against the four tiers above.
            </p>
          </div>
        </div>
        {rig && !editing ? (
          <TierResults
            game={game}
            rig={rig}
            onEdit={() => setEditing(true)}
            onClear={() => {
              saveRig(null);
              setEditing(false);
            }}
          />
        ) : (
          <div className="panel narrow-panel">
            <RigForm
              initial={rig}
              onSave={(r) => {
                saveRig(r);
                setEditing(false);
              }}
              onCancel={rig ? () => setEditing(false) : undefined}
            />
          </div>
        )}
      </div>
    </section>
  );
}
