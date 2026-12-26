import { defineConfig } from "vite-plus";

export default defineConfig({
	assetsInclude: ["**/*.parquet"],
	test: { include: ["test/**/*.test.ts"] },
});
