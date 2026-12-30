import { createRouter, createWebHashHistory } from "vue-router";
import DashboardView from "./views/DashboardView.vue";
import StackView from "./views/StackView.vue";
import StacksView from "./views/StacksView.vue";

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: "/", component: DashboardView },
    { path: "/stacks", component: StacksView },
    { path: "/stack/:name", component: StackView, props: true },
  ],
});
