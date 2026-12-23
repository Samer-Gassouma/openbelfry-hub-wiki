/**
 * Strictly factual knowledge base extracted from https://valleyofthecommons.com/.
 *
 * Do not add addresses, prices, schedules, or any other facts that are not
 * stated on the official website. This module is the ground truth passed to
 * the grounded chat assistant.
 */

export interface WebsiteWeek {
  number: number;
  title: string;
  description: string;
}

export interface WebsiteSource {
  title: string;
  url: string;
  edition: string;
  location: string;
  dates: string;
  locationAndDates: string;
  quote: {
    text: string;
    author: string;
  };
  overview: {
    tagline: string;
    statements: string[];
  };
  weeksHeading: string;
  weeks: WebsiteWeek[];
}

export const WEBSITE_SOURCE: WebsiteSource = {
  title: "Valley of the Commons — Official Website",
  url: "https://valleyofthecommons.com/",
  edition: "Second Edition",
  location: "Commons Hub, Austria",
  dates: "4 July – 5 September 2027",
  locationAndDates: "Commons Hub, Austria | 4 July – 5 September 2027",
  quote: {
    text: "The ultimate, hidden truth of the world is that it is something that we make, and could just as easily make differently.",
    author: "David Graeber",
  },
  overview: {
    tagline: "So let's make it differently, together.",
    statements: [
      "The second edition of the Valley of the Commons turns our alpine village into an intentional container for collective dreaming and building protopian societies. It is an exercise in placemaking that roots big ideas in the realities of our quietly emptying valley, surrounded by rocky mountains, lush forests, and pristine rivers.",
      "Thinkers, builders, artists and neighbours come together to shape the world we are reaching towards. This is an invitation to explore novel ideas, tools and institutional forms that inspire us to drive systemic shifts towards mutual flourishing.",
    ],
  },
  weeksHeading: "Nine weeks. Nine worlds to explore.",
  weeks: [
    {
      number: 1,
      title: "Commoning",
      description:
        "Beyond the market-state duality, we explore a third way: people sharing what they depend on, and looking after it together. This sets the scene for the summer, and for the valley at large.",
    },
    {
      number: 2,
      title: "Distributed Computing & Convivial Technologies",
      description:
        "What if our tools served us, instead of the other way round? We explore technology that is calm, shared and in the hands of the people who use it.",
    },
    {
      number: 3,
      title: "AI: Promise & Peril",
      description:
        "Leaving big tech's AI gold rush aside, we ask the ethical questions underneath: what would it take for AI to serve humanity, and who gets to decide?",
    },
    {
      number: 4,
      title: "Prologue to Protopia",
      description:
        "Before facing the constraints of reality, let us dream big: hyperstition the solarpunk transition 2050 (tell it until it comes true), weave a playable world beyond the valley's physical confines, and speculate on the metaphysical potential behind both.",
    },
    {
      number: 5,
      title: "Intersect",
      description:
        "Colliding protopian aspirations with a dystopian outlook, we set out to plan for the apocalypse, while planting the seeds of rebirth. Reality notwithstanding, this world is ours to make, starting now.",
    },
    {
      number: 6,
      title: "The Happening",
      description:
        "Living life as if we were already free: we dance, we cook, we play, we build, all of it co-created. Hatching from our determination to remake this world, we begin by celebrating it.",
    },
    {
      number: 7,
      title: "Privacy & Autonomy",
      description:
        "Freedoms nobody cares for don't stay freedoms for long. From encrypted tools to self-governed institutions, we explore how to protect the ones we have, and claim the ones we're missing.",
    },
    {
      number: 8,
      title: "More-than-Human",
      description:
        'Widening the view beyond ourselves, to rivers, forests, fungi and other neighbours, we ask: who belongs to the "we" that shapes this valley, and how do we listen to those who don\'t speak our language?',
    },
    {
      number: 9,
      title: "Mutualism & Solidarity Economies",
      description:
        "Nature runs on cooperation, and so could our economy. We turn a summer of ideas into things that last: cooperative housing, commons-based production and jointly managed funds.",
    },
  ],
};

/** Formats the official website knowledge base into a prompt-ready text block. */
export function getWebsiteKnowledgeText(): string {
  const lines: string[] = [
    `# ${WEBSITE_SOURCE.title}`,
    `URL: ${WEBSITE_SOURCE.url}`,
    `Edition: ${WEBSITE_SOURCE.edition}`,
    `Location & Dates: ${WEBSITE_SOURCE.locationAndDates}`,
    "",
    `Quote: "${WEBSITE_SOURCE.quote.text}" — ${WEBSITE_SOURCE.quote.author}`,
    "",
    "## Overview",
    `- ${WEBSITE_SOURCE.overview.tagline}`,
    ...WEBSITE_SOURCE.overview.statements.map((statement) => `- ${statement}`),
    "",
    `## ${WEBSITE_SOURCE.weeksHeading}`,
  ];

  for (const week of WEBSITE_SOURCE.weeks) {
    lines.push(`${week.number}. ${week.title} — ${week.description}`);
  }

  return lines.join("\n");
}
