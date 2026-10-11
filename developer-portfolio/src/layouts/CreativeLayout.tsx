import { Navbar as CreativeNavbar } from "../creative/components/layout/Navbar";
import { Hero as CreativeHero } from "../creative/components/sections/Hero";
import { About as CreativeAbout } from "../creative/components/sections/About";
import { Projects as CreativeProjects } from "../creative/components/sections/Projects";
import { Skills as CreativeSkills } from "../creative/components/sections/Skills";
import { ShowreelSection } from "../creative/components/sections/ShowreelSection";
import { Certifications as CreativeCertifications } from "../creative/components/sections/Certifications";
import { Hackathons as CreativeHackathons } from "../creative/components/sections/Hackathons";
import { Experience as CreativeExperience } from "../creative/components/sections/Experience";
import { Contact as CreativeContact } from "../creative/components/sections/Contact";
import { Footer as CreativeFooter } from "../creative/components/layout/Footer";

/** Creative lens (moved out of App.tsx so it loads as its own chunk). */
export default function CreativeLayout() {
  return (
    <>
      <CreativeNavbar />
      <main className="min-h-screen bg-bg">
        <CreativeHero />
        <CreativeAbout />
        <CreativeProjects />
        <CreativeSkills />
        <ShowreelSection />
        <CreativeCertifications />
        <CreativeHackathons />
        <CreativeExperience />
        <CreativeContact />
      </main>
      <CreativeFooter />
    </>
  );
}
