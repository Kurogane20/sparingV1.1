<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import PasswordField from '@/Components/PasswordField.vue';
import { PASSWORD_RULE, ROLES, accountErrors, accountForm, accountPayload, makePassword } from '@/Utils/accounts.js';

// Who someone is, what they may do and which sites they see: a new account, or changes to one that exists.
const props = defineProps({
  account: { type: Object, default: null },    // null: a new account
  sites: { type: Array, required: true },
  own: { type: Boolean, default: false },      // the account of the one looking at it
  saving: { type: Boolean, default: false },
  error: { type: String, default: '' },        // what the server said
});
const emit = defineEmits(['save', 'cancel', 'dirty']);

const isNew = !props.account;
const form = reactive(accountForm(props.account));
const start = JSON.stringify(form);
const dirty = computed(() => JSON.stringify(form) !== start);
const errors = computed(() => accountErrors(form, { isNew }));
const tried = ref(false);   // errors show once the button was pressed
const shown = (field) => (tried.value ? errors.value[field] ?? '' : '');
watch(dirty, (value) => emit('dirty', value));

const heading = ref(null);
const password = ref(null);
onMounted(() => { if (!isNew) heading.value?.focus(); });

function invent() {
  form.password = makePassword();
  password.value.show();
}
function submit() {
  tried.value = true;
  if (!Object.keys(errors.value).length) emit('save', accountPayload(form, props.account));
}

const FIELDS = [
  { key: 'name', label: 'Nama', max: 120, hint: 'Nama orang atau perusahaan. Tampil pada alarm dan perawatan yang ditangani.' },
  { key: 'email', label: 'Email', max: 255, type: 'email', hint: 'Dipakai untuk masuk.' },
];
const INPUT = 'mt-1 min-h-[40px] w-full rounded-lg border bg-white px-3 text-base text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary sm:text-sm';
const PLAIN = 'min-h-[40px] rounded-lg border border-[#DCE6E6] bg-white px-4 text-[13px] font-semibold text-ink hover:border-[#A9C4C5] hover:bg-[#F7FAFA] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary';
</script>

<template>
  <form class="space-y-4" novalidate autocomplete="off" @submit.prevent="submit">
    <h3 v-if="!isNew" ref="heading" tabindex="-1" class="text-[15px] font-bold text-ink focus-visible:outline-none focus-visible:ring-0">Ubah akun</h3>
    <div v-for="field in FIELDS" :key="field.key">
      <label :for="`account-${field.key}`" class="text-[13px] font-semibold text-ink">{{ field.label }}</label>
      <input
        :id="`account-${field.key}`"
        v-model="form[field.key]"
        :type="field.type ?? 'text'"
        autocomplete="off"
        :maxlength="field.max"
        :class="[INPUT, shown(field.key) ? 'border-breach' : 'border-[#DCE6E6]']"
        :aria-invalid="shown(field.key) ? 'true' : undefined"
        :aria-describedby="`account-${field.key}-note`"
      />
      <p :id="`account-${field.key}-note`" class="mt-1 text-xs" :class="shown(field.key) ? 'font-semibold text-breach' : 'text-muted'">{{ shown(field.key) || field.hint }}</p>
    </div>
    <div v-if="isNew">
      <PasswordField id="account-password" ref="password" v-model="form.password" label="Password awal" :hint="PASSWORD_RULE" :error="shown('password')" />
      <button type="button" class="mt-1 min-h-[32px] text-[13px] font-semibold text-primary hover:underline" @click="invent">Buatkan password</button>
    </div>

    <fieldset v-if="!own">
      <legend class="text-[13px] font-semibold text-ink">Peran</legend>
      <div class="mt-1 divide-y divide-line overflow-hidden rounded-lg border border-[#DCE6E6]">
        <label v-for="role in ROLES" :key="role.key" class="flex cursor-pointer items-start gap-2.5 px-3 py-2.5" :class="form.role === role.key ? 'bg-primary-soft' : 'bg-white hover:bg-[#F7FAFA]'">
          <input v-model="form.role" type="radio" name="account-role" :value="role.key" class="mt-0.5 h-4 w-4 shrink-0 accent-primary border-[#A9C4C5] text-primary focus:ring-primary" />
          <span class="min-w-0 text-[13px]"><span class="block font-semibold text-ink">{{ role.label }}</span><span class="block text-xs text-muted">{{ role.can }}</span></span>
        </label>
      </div>
    </fieldset>
    <p v-else class="text-xs text-muted">Peran akun Anda sendiri hanya bisa diubah oleh admin lain.</p>

    <fieldset v-if="form.role !== 'admin'">
      <legend class="text-[13px] font-semibold text-ink">Lokasi yang bisa dilihat</legend>
      <div class="mt-1 divide-y divide-line overflow-hidden rounded-lg border border-[#DCE6E6]">
        <label v-for="site in sites" :key="site.uid" class="flex min-h-[40px] cursor-pointer items-center gap-2.5 bg-white px-3 py-2 text-[13px] hover:bg-[#F7FAFA]">
          <input v-model="form.site_uids" type="checkbox" :value="site.uid" class="h-4 w-4 shrink-0 accent-primary rounded border-[#A9C4C5] text-primary focus:ring-primary" />
          <span class="min-w-0"><span class="font-semibold text-ink">{{ site.name }}</span> <span class="text-muted">{{ site.company_name }}</span></span>
        </label>
        <p v-if="!sites.length" class="px-3 py-2.5 text-[13px] text-muted">Belum ada lokasi.</p>
      </div>
      <p v-if="!form.site_uids.length" class="mt-1 text-xs" :class="isNew && !tried ? 'text-muted' : 'font-semibold text-breach'">Tanpa lokasi, akun ini bisa masuk tetapi tidak melihat data apa pun.</p>
    </fieldset>

    <p v-if="error" class="text-[13px] font-semibold text-breach" role="alert">{{ error }}</p>
    <div class="flex flex-wrap gap-2 border-t border-line pt-4">
      <button type="submit" class="min-h-[40px] rounded-lg bg-primary px-4 text-[13px] font-semibold text-white hover:bg-primary-dark disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary" :disabled="saving || !dirty">
        {{ saving ? 'Menyimpan…' : isNew ? 'Tambah akun' : 'Simpan perubahan' }}
      </button>
      <button type="button" :class="PLAIN" @click="emit('cancel')">Batal</button>
    </div>
  </form>
</template>
