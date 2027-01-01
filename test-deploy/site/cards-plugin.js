// Fills Kiwi with sample messages in place of connecting to IRC. See build.js for its settings
/* global kiwi */
kiwi.plugin('cards', (kiwi) => {
    const component = {
        render: (h) => h('div'),
        mounted() {
            const { layout, groups } = kiwi.state.setting('cards');
            const network = kiwi.state.addNetwork('Samples', 'you', { server: 'none.invalid' });

            groups.forEach(({ buffer: name, messages }) => {
                const buffer = kiwi.state.addBuffer(network.id, name);
                buffer.joined = true;
                buffer.topic = `${layout} layout, sample messages only`;
                messages.forEach(({ nick, text }) => {
                    kiwi.state.addMessage(buffer, { nick, message: text, type: 'privmsg' });
                });
            });

            this.$emit('start');
            kiwi.state.setActiveBuffer(network.id, groups[0].buffer);
        },
    };
    kiwi.addStartup('cards', component);
});
