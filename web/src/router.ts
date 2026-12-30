import { createRouter, createWebHashHistory } from "vue-router";
import DashboardView from "./views/DashboardView.vue";
import StackView from "./views/StackView.vue";

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: "/", component: DashboardView },
    { path: "/stack/:name", component: StackView, props: true },
  ],
});
