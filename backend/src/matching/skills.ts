import { containsPhrase, normalize, uniq } from '../common/text.js';

/** Canonical name, then aliases after "=". Only used to spot skills; nothing is ever added to a profile from here. */
const LEXICON = `
JavaScript=js,ecmascript,es6|TypeScript=ts|Python|Java|C#=csharp,c sharp|C++=cpp|Go=golang|Rust|Ruby|PHP|Kotlin|Swift|Scala|R programming|Dart|Perl|Elixir|MATLAB|Bash=shell scripting,shell
HTML=html5|CSS=css3|Sass=scss|Tailwind CSS=tailwind,tailwindcss|Bootstrap|React=reactjs,react.js|React Native|Next.js=nextjs|Vue.js=vue,vuejs|Nuxt|Angular=angularjs|Svelte|Redux|Zustand|TanStack Query=react query|jQuery|Webpack|Vite|Three.js|D3.js=d3|Flutter|Android|iOS|Electron
Node.js=node,nodejs|Express=express.js,expressjs|NestJS=nest.js|Django|Flask|FastAPI|Spring Boot=springboot|Spring|Laravel|Ruby on Rails=rails|.NET=dotnet,asp.net,.net core|Hibernate|GraphQL|REST APIs=rest api,restful,rest|gRPC|WebSockets=websocket,socket.io|Microservices=microservice|OpenAPI=swagger|OAuth=oauth2|JWT
PostgreSQL=postgres|MySQL|MongoDB=mongo|SQLite|Oracle Database=oracle db|SQL Server=mssql|Redis|Elasticsearch|Cassandra|DynamoDB|Firebase|Supabase|SQL|NoSQL|Prisma|TypeORM|Sequelize|Snowflake|BigQuery|Redshift|Databricks|dbt
AWS=amazon web services|Azure=microsoft azure|Google Cloud=gcp,google cloud platform|Docker|Kubernetes=k8s|Terraform|Ansible|Jenkins|GitHub Actions|GitLab CI=gitlab ci/cd|CI/CD=cicd,continuous integration|Linux|Nginx|Serverless=aws lambda|Helm|Prometheus|Grafana|Datadog|CloudFormation
Git|GitHub|GitLab|Jira|Agile|Scrum|Kanban|TDD=test driven development|System Design|Design Patterns|Data Structures=dsa|Algorithms|OOP=object oriented programming
Jest|Vitest|Cypress|Playwright|Selenium|JUnit|Pytest|Postman|Test Automation=automation testing|Manual Testing
Machine Learning=ml|Deep Learning|Natural Language Processing=nlp|Computer Vision|TensorFlow|PyTorch|scikit-learn=sklearn|Keras|Pandas|NumPy|OpenCV|Hugging Face=huggingface|LLMs=llm,large language models|LangChain|LangGraph|RAG=retrieval augmented generation|Prompt Engineering|Generative AI=genai,gen ai|MLOps|Statistics|A/B Testing
Apache Spark=spark,pyspark|Hadoop|Kafka=apache kafka|Airflow=apache airflow|RabbitMQ|ETL|Data Warehousing|Data Modeling=data modelling|Data Analysis=data analytics|Data Visualization|Power BI=powerbi|Tableau|Looker|Excel=microsoft excel,ms excel|Google Analytics
Figma|Adobe XD|Photoshop|Illustrator|UI Design|UX Design|User Research|Wireframing|Prototyping|Design Systems|Accessibility=wcag,a11y
Product Management|Project Management|Stakeholder Management|Roadmapping|Business Analysis|Requirements Gathering|SEO|SEM|Content Writing|Copywriting|Digital Marketing|Social Media Marketing|Email Marketing|Salesforce|HubSpot|CRM|SAP|Tally|GST|Financial Modeling=financial modelling|Accounting|Recruitment|Customer Support|Negotiation
Cybersecurity=information security|Penetration Testing|SIEM|Networking|Blockchain|Solidity|Embedded Systems|IoT|Unity|Unreal Engine
`;

interface Entry {
  name: string;
  forms: string[];
}

const ENTRIES: Entry[] = LEXICON.trim().split(/[\n|]/).filter(Boolean).map((raw) => {
  const [name = '', aliases = ''] = raw.split('=');
  return { name, forms: uniq([normalize(name), ...aliases.split(',').map(normalize)]).filter(Boolean) };
});
const BY_FORM = new Map(ENTRIES.flatMap((e) => e.forms.map((f) => [f, e.name] as const)));

/** Short forms that are also ordinary words need a capital letter or a list around them to count. */
const AMBIGUOUS = new Map<string, RegExp>([
  ['go', /\bGo(lang)?\b(?=\s*[,/|;)•\n]|\s+(developer|engineer|programming|and [A-Z]))/],
  ['rest', /\bREST\b/], ['express', /\bExpress(\.js|JS)?\b/], ['spring', /\bSpring\b/], ['swift', /\bSwift\b/], ['rust', /\bRust\b/], ['dart', /\bDart\b/],
  ['node', /\bNode\b/], ['ts', /\bTS\b/], ['js', /\bJS\b/], ['ml', /\bML\b/], ['spark', /\bSpark\b/], ['shell', /\b(S|s)hell\b/], ['excel', /\bExcel\b/],
  ['unity', /\bUnity\b/], ['helm', /\bHelm\b/], ['vue', /\bVue\b/], ['tally', /\bTally\b/], ['rails', /\bRails\b/], ['looker', /\bLooker\b/], ['rag', /\bRAG\b/],
]);

export const canonicalSkill = (raw: string): string => BY_FORM.get(normalize(raw)) ?? raw.trim();

export const skillKey = (raw: string): string => normalize(canonicalSkill(raw));

/** Skills named in a text: the lexicon plus any extra names, such as the user's own skills. */
export function findSkills(text: string, extra: string[] = []): string[] {
  const haystack = normalize(text);
  const found = new Map<string, string>();
  for (const entry of ENTRIES) {
    const hit = entry.forms.some((form) => {
      if (!containsPhrase(haystack, form)) return false;
      const strict = AMBIGUOUS.get(form);
      return strict ? strict.test(text) : true;
    });
    if (hit) found.set(normalize(entry.name), entry.name);
  }
  for (const name of extra) {
    const key = skillKey(name);
    if (!found.has(key) && !AMBIGUOUS.has(key) && containsPhrase(haystack, name)) found.set(key, canonicalSkill(name));
  }
  return [...found.values()];
}
