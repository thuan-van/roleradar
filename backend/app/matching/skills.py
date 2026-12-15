"""The skills RoleRadar recognizes. Plain data: to teach it a skill, add a line here.

Every skill is found by its name and aliases, in one of three ways:

- `s(name, category, *aliases)`: matched in any capitalization.
- `cased=(...)`: names that are also ordinary words ("Spark", "Excel"). Matched only as written.
- `ambiguous=(...)`: names too common even when capitalized ("Go", "C"). Matched as written, and
  only next to another skill in a list or after a cue such as "experience in".

`implies` is one-way: PostgreSQL on a resume satisfies a request for SQL, but not the reverse.
Changing anything here changes scores, so bump SCORING_VERSION in score.py.
"""

from dataclasses import dataclass
from enum import StrEnum


class Category(StrEnum):
    LANGUAGE = "language"
    FRONTEND = "frontend"
    BACKEND = "backend"
    MOBILE = "mobile"
    DATABASE = "database"
    DATA = "data"
    ML = "ml"
    INFRA = "infra"
    TESTING = "testing"
    SECURITY = "security"
    EMBEDDED = "embedded"
    TOOL = "tool"
    CONCEPT = "concept"


@dataclass(frozen=True)
class Skill:
    name: str
    category: Category
    aliases: tuple[str, ...] = ()
    cased: tuple[str, ...] = ()
    ambiguous: tuple[str, ...] = ()
    implies: tuple[str, ...] = ()
    # Words that show a match is ordinary English when they come right after it.
    not_before: tuple[str, ...] = ()


def s(
    name: str,
    category: Category,
    *aliases: str,
    cased: tuple[str, ...] = (),
    ambiguous: tuple[str, ...] = (),
    implies: tuple[str, ...] = (),
    not_before: tuple[str, ...] = (),
) -> Skill:
    # The name itself is an any-case alias unless it was listed as needing more care.
    if name not in (*cased, *ambiguous):
        aliases = (name, *aliases)
    return Skill(name, category, aliases, cased, ambiguous, implies, not_before)


C = Category

SKILLS: tuple[Skill, ...] = (
    # Languages
    s("Python", C.LANGUAGE, "python3"),
    s("Java", C.LANGUAGE),
    s("JavaScript", C.LANGUAGE, "ecmascript", "es6", cased=("JS",)),
    s("TypeScript", C.LANGUAGE, implies=("JavaScript",)),
    s("C", C.LANGUAGE, ambiguous=("C",)),
    s("C++", C.LANGUAGE, "cpp", "c++11", "c++14", "c++17", "c++20"),
    s("C#", C.LANGUAGE, "csharp", "c sharp"),
    s("Go", C.LANGUAGE, "golang", ambiguous=("Go",)),
    s("Rust", C.LANGUAGE, cased=("Rust",)),
    s("Ruby", C.LANGUAGE, cased=("Ruby",)),
    s("PHP", C.LANGUAGE),
    s("Swift", C.LANGUAGE, ambiguous=("Swift",)),
    s("Kotlin", C.LANGUAGE),
    s("Scala", C.LANGUAGE, cased=("Scala",)),
    s("R", C.LANGUAGE, "rstudio", ambiguous=("R",)),
    s("Julia", C.LANGUAGE, ambiguous=("Julia",)),
    s("Dart", C.LANGUAGE, cased=("Dart",)),
    s("Elixir", C.LANGUAGE, cased=("Elixir",)),
    s("Haskell", C.LANGUAGE),
    s("Perl", C.LANGUAGE),
    s("Lua", C.LANGUAGE, cased=("Lua",)),
    s("MATLAB", C.LANGUAGE),
    s("Objective-C", C.LANGUAGE, "objective c"),
    s(
        "Assembly",
        C.LANGUAGE,
        "assembly language",
        "x86 assembly",
        "arm assembly",
        ambiguous=("Assembly",),
    ),
    s("Bash", C.LANGUAGE, "shell scripting", "shell scripts", cased=("Bash",)),
    s("PowerShell", C.LANGUAGE),
    s("SQL", C.LANGUAGE),
    # Frontend
    s("HTML", C.FRONTEND, "html5"),
    s("CSS", C.FRONTEND, "css3"),
    s(
        "React",
        C.FRONTEND,
        "react.js",
        "reactjs",
        cased=("React",),
        implies=("JavaScript",),
        not_before=("to", "quickly", "well", "fast", "calmly", "promptly", "swiftly", "when"),
    ),
    s("Redux", C.FRONTEND),
    s("Next.js", C.FRONTEND, "nextjs", implies=("React",)),
    s("Vue", C.FRONTEND, "vue.js", "vuejs", implies=("JavaScript",)),
    s("Angular", C.FRONTEND, "angularjs", "angular.js", implies=("JavaScript",)),
    s("Svelte", C.FRONTEND, "sveltekit", "svelte.js", cased=("Svelte",)),
    s("jQuery", C.FRONTEND),
    s("Tailwind CSS", C.FRONTEND, "tailwindcss", "tailwind", implies=("CSS",)),
    s("Sass", C.FRONTEND, "scss", cased=("Sass",), implies=("CSS",)),
    s("Webpack", C.FRONTEND),
    s("Vite", C.FRONTEND, cased=("Vite",)),
    s("Three.js", C.FRONTEND, "threejs"),
    s("WebGL", C.FRONTEND),
    s("Accessibility", C.FRONTEND, "a11y", "wcag", "web accessibility"),
    # Backend
    s("Node.js", C.BACKEND, "nodejs", "node js", cased=("Node",), implies=("JavaScript",)),
    s("Express", C.BACKEND, "express.js", "expressjs", ambiguous=("Express",)),
    s("NestJS", C.BACKEND, "nest.js"),
    s("Django", C.BACKEND, "django rest framework", implies=("Python",)),
    s("Flask", C.BACKEND, cased=("Flask",), implies=("Python",)),
    s("FastAPI", C.BACKEND, "fast api", implies=("Python",)),
    s(
        "Spring",
        C.BACKEND,
        "spring boot",
        "springboot",
        "spring framework",
        "spring mvc",
        ambiguous=("Spring",),
    ),
    s("Hibernate", C.BACKEND, cased=("Hibernate",)),
    s("Ruby on Rails", C.BACKEND, "ror", cased=("Rails",), implies=("Ruby",)),
    s("Laravel", C.BACKEND, implies=("PHP",)),
    s(".NET", C.BACKEND, "dotnet", "asp.net", ".net core", "asp.net core"),
    s("GraphQL", C.BACKEND),
    s(
        "REST APIs",
        C.BACKEND,
        "rest api",
        "restful",
        "restful api",
        "restful apis",
        "restful services",
        "rest services",
        cased=("REST",),
    ),
    s("gRPC", C.BACKEND),
    s("WebSockets", C.BACKEND, "websocket", "web sockets"),
    s("Microservices", C.BACKEND, "microservice", "micro services", "microservice architecture"),
    s("Kafka", C.BACKEND, "apache kafka"),
    s("RabbitMQ", C.BACKEND),
    s("Protocol Buffers", C.BACKEND, "protobuf", "protobufs"),
    s("OAuth", C.SECURITY, "oauth2", "oauth 2.0", "openid connect", "oidc"),
    # Mobile
    s("iOS", C.MOBILE),
    s("Android", C.MOBILE, "android sdk", "android studio"),
    s("React Native", C.MOBILE, implies=("React",)),
    s("Flutter", C.MOBILE, cased=("Flutter",), implies=("Dart",)),
    s("SwiftUI", C.MOBILE, implies=("Swift", "iOS")),
    s("UIKit", C.MOBILE, implies=("iOS",)),
    s("Jetpack Compose", C.MOBILE, implies=("Kotlin", "Android")),
    # Databases
    s("PostgreSQL", C.DATABASE, "postgres", "postgre sql", "psql", implies=("SQL",)),
    s("MySQL", C.DATABASE, "mariadb", implies=("SQL",)),
    s("SQLite", C.DATABASE, implies=("SQL",)),
    s("SQL Server", C.DATABASE, "mssql", "ms sql", "t-sql", "tsql", implies=("SQL",)),
    s("Oracle Database", C.DATABASE, "oracle db", "pl/sql", "plsql", implies=("SQL",)),
    s("NoSQL", C.DATABASE),
    s("MongoDB", C.DATABASE, "mongo", implies=("NoSQL",)),
    s("Redis", C.DATABASE, implies=("NoSQL",)),
    s("DynamoDB", C.DATABASE, "dynamo db", implies=("NoSQL",)),
    s("Cassandra", C.DATABASE, "apache cassandra", implies=("NoSQL",)),
    s("Elasticsearch", C.DATABASE, "elastic search", "opensearch"),
    s("Neo4j", C.DATABASE),
    s("Firebase", C.DATABASE, "firestore"),
    s("Supabase", C.DATABASE, implies=("PostgreSQL",)),
    # Data
    s("Spark", C.DATA, "apache spark", "pyspark", cased=("Spark",)),
    s("Hadoop", C.DATA, "mapreduce", "hdfs"),
    s("Airflow", C.DATA, "apache airflow"),
    s("dbt", C.DATA, cased=("dbt",)),
    s("Snowflake", C.DATA, cased=("Snowflake",), implies=("SQL",)),
    s("BigQuery", C.DATA, "big query", implies=("SQL",)),
    s("Redshift", C.DATA, "amazon redshift", implies=("SQL",)),
    s("Databricks", C.DATA),
    s("Flink", C.DATA, "apache flink"),
    s("ETL", C.DATA, "etl pipelines", "elt", "data pipelines", "data pipeline"),
    s("Pandas", C.DATA, cased=("Pandas", "pandas"), implies=("Python",)),
    s("NumPy", C.DATA, implies=("Python",)),
    s("Tableau", C.DATA),
    s("Power BI", C.DATA, "powerbi"),
    s("Looker", C.DATA, cased=("Looker",)),
    s("Excel", C.DATA, "microsoft excel", cased=("Excel",), not_before=("in", "at", "as", "under")),
    # Machine learning
    s("Machine Learning", C.ML, cased=("ML",)),
    s("Deep Learning", C.ML, "neural networks", implies=("Machine Learning",)),
    s("PyTorch", C.ML, "torch", implies=("Python", "Deep Learning")),
    s("TensorFlow", C.ML, implies=("Deep Learning",)),
    s("Keras", C.ML, implies=("Deep Learning",)),
    s("scikit-learn", C.ML, "sklearn", implies=("Python", "Machine Learning")),
    s("NLP", C.ML, "natural language processing"),
    s("Computer Vision", C.ML),
    s("OpenCV", C.ML, implies=("Computer Vision",)),
    s("LLMs", C.ML, "llm", "large language models", "large language model"),
    s("Generative AI", C.ML, "genai", "gen ai"),
    s("RAG", C.ML, "retrieval augmented generation", cased=("RAG",)),
    s("LangChain", C.ML),
    s("Hugging Face", C.ML, "huggingface"),
    s("MLOps", C.ML, "ml ops"),
    # Infrastructure
    s("AWS", C.INFRA, "amazon web services", "ec2", "aws lambda", "ecs", "cloudformation"),
    s("Google Cloud", C.INFRA, "gcp", "google cloud platform"),
    s("Azure", C.INFRA, "microsoft azure"),
    s("Docker", C.INFRA, "docker compose", implies=("Containers",)),
    s("Containers", C.INFRA, "containerization", "containerized", "containerisation"),
    s("Kubernetes", C.INFRA, "k8s", "eks", "gke", "aks", implies=("Containers",)),
    s("Helm", C.INFRA, cased=("Helm",)),
    s("Terraform", C.INFRA, implies=("Infrastructure as Code",)),
    s("Ansible", C.INFRA),
    s("Infrastructure as Code", C.INFRA, "iac"),
    s(
        "CI/CD",
        C.INFRA,
        "ci / cd",
        "cicd",
        "ci-cd",
        "continuous integration",
        "continuous delivery",
        "continuous deployment",
    ),
    s("GitHub Actions", C.INFRA, implies=("CI/CD",)),
    s("GitLab CI", C.INFRA, "gitlab ci/cd", implies=("CI/CD",)),
    s("Jenkins", C.INFRA, implies=("CI/CD",)),
    s("CircleCI", C.INFRA, "circle ci", implies=("CI/CD",)),
    s("Linux", C.INFRA, "ubuntu", "debian", "red hat", "rhel"),
    s("Unix", C.INFRA),
    s("Nginx", C.INFRA),
    s("Serverless", C.INFRA),
    s("Prometheus", C.INFRA),
    s("Grafana", C.INFRA),
    s("Datadog", C.INFRA),
    s("Observability", C.INFRA, "opentelemetry"),
    s(
        "Networking",
        C.INFRA,
        "tcp/ip",
        "computer networking",
        cased=("TCP",),
        not_before=("event", "events", "opportunities", "lunches"),
    ),
    # Testing
    s("Unit Testing", C.TESTING, "unit tests", "unit test"),
    s("Integration Testing", C.TESTING, "integration tests", "integration test"),
    s("End-to-End Testing", C.TESTING, "end-to-end tests", "e2e testing", "e2e tests", "e2e"),
    s("Test-Driven Development", C.TESTING, "tdd"),
    s("Test Automation", C.TESTING, "automated testing", "automated tests"),
    s("Jest", C.TESTING, cased=("Jest",), implies=("Unit Testing",)),
    s("Vitest", C.TESTING, implies=("Unit Testing",)),
    s("pytest", C.TESTING, implies=("Python", "Unit Testing")),
    s("JUnit", C.TESTING, implies=("Java", "Unit Testing")),
    s("Cypress", C.TESTING, cased=("Cypress",), implies=("End-to-End Testing",)),
    s("Playwright", C.TESTING, cased=("Playwright",), implies=("End-to-End Testing",)),
    s("Selenium", C.TESTING, implies=("Test Automation",)),
    # Security
    s("Cryptography", C.SECURITY),
    s("Penetration Testing", C.SECURITY, "pentesting", "pen testing"),
    s("OWASP", C.SECURITY),
    s("SIEM", C.SECURITY),
    # Embedded
    s("Embedded Systems", C.EMBEDDED, "embedded software", "firmware"),
    s("RTOS", C.EMBEDDED, "freertos", "real-time operating systems"),
    s("FPGA", C.EMBEDDED, "fpgas"),
    s("Verilog", C.EMBEDDED, "systemverilog", "vhdl"),
    s("Arduino", C.EMBEDDED),
    s("ROS", C.EMBEDDED, "robot operating system", cased=("ROS",)),
    s("CUDA", C.EMBEDDED),
    # Tools and concepts
    s("Git", C.TOOL, "github", "gitlab", "bitbucket", cased=("Git", "git")),
    s("Jira", C.TOOL),
    s("Figma", C.TOOL),
    s("Postman", C.TOOL, cased=("Postman",)),
    s("Agile", C.CONCEPT, "agile development", "scrum", cased=("Agile",)),
    s("Data Structures", C.CONCEPT, "data structure"),
    s("Algorithms", C.CONCEPT, "algorithm"),
    s("Object-Oriented Programming", C.CONCEPT, "object oriented design", "oop", "object-oriented"),
    s("Distributed Systems", C.CONCEPT, "distributed system", "distributed computing"),
    s("System Design", C.CONCEPT, "systems design"),
    s("Operating Systems", C.CONCEPT),
    s("Concurrency", C.CONCEPT, "multithreading", "multi-threading", "multithreaded"),
    s("Design Patterns", C.CONCEPT),
)

SKILLS_BY_NAME = {skill.name: skill for skill in SKILLS}
