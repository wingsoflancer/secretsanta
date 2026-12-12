import { useEffect, useRef, useState } from 'react';

/** Flicks through random names, slowing down, then lands on `final`. */
export default function NameSpinner({ names, final, onDone, steps = 28 }) {
  const [current, setCurrent] = useState(names[0] ?? '🎁');
  const [landed, setLanded] = useState(false);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    let i = 0;
    let delay = 50;
    let timer;
    const tick = () => {
      i++;
      if (i >= steps) {
        setCurrent(final);
        setLanded(true);
        doneRef.current?.();
        return;
      }
      setCurrent(names[Math.floor(Math.random() * names.length)]);
      delay *= 1.12;
      timer = setTimeout(tick, delay);
    };
    timer = setTimeout(tick, delay);
    return () => clearTimeout(timer);
  }, [names, final, steps]);

  return (
    <div className={`spinner ${landed ? 'landed' : ''}`}>
      <div className="spinner-name">{current}</div>
    </div>
  );
}
