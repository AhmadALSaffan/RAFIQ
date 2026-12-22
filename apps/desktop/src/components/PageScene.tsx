/**
 * Standing behind a page's box: someone for the work that's chosen, with the sun (or the moon)
 * where the hour puts it. Whoever was there ducks behind the box and the next one comes up. They lean
 * in while something's being written and hop when a job is saved. Nothing here moves by itself.
 */

import { memo, useEffect } from "react";
import { AnimatePresence, motion, useAnimationControls, useReducedMotion } from "motion/react";
import { skyAt } from "../features/home/today";
import { Illustration, type Scene } from "./Illustration";

/** Where the stars are, from the scene's top corner. */
const STARS = [
  [18, 34],
  [52, 12],
  [96, 40],
  [190, 18],
  [226, 58],
  [246, 26],
  [30, 92],
] as const;

export const PageScene = memo(function PageScene({ person, writing = false, cheer = 0 }: { person: Scene; writing?: boolean; /** Goes up by one for each hop. */ cheer?: number }) {
  const still = useReducedMotion() ?? false;
  const hop = useAnimationControls();
  const sky = skyAt(new Date());
  useEffect(() => {
    if (cheer && !still) void hop.start({ y: [0, -22, 0, -9, 0], transition: { duration: 0.75, times: [0, 0.28, 0.55, 0.76, 1], ease: "easeInOut" } });
  }, [cheer, still, hop]);

  return (
    <div className="home-scene" data-night={sky.night} aria-hidden>
      {sky.night && STARS.map(([left, top]) => <i key={left} style={{ left, top }} />)}
      <motion.div className="home-sun" initial={still ? false : { x: sky.x, y: 120 }} animate={{ x: sky.x, y: -sky.y }} transition={{ duration: 1.1, ease: [0.16, 1, 0.3, 1] }} />
      <motion.div className="home-person" animate={hop}>
        <AnimatePresence initial={false}>
          <motion.div
            key={person}
            className="absolute inset-0"
            initial={still ? { opacity: 0 } : { y: "104%" }}
            animate={still ? { opacity: 1 } : { y: 0, transition: { type: "spring", stiffness: 260, damping: 22, delay: 0.1 } }}
            exit={still ? { opacity: 0 } : { y: "104%", transition: { duration: 0.16, ease: "easeIn" } }}
          >
            <div className="home-lean" data-writing={writing}>
              <Illustration scene={person} size={196} />
            </div>
          </motion.div>
        </AnimatePresence>
      </motion.div>
    </div>
  );
});
