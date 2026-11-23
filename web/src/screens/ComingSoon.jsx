import { PageHeader, Empty } from '../components/ui.jsx';

export default function ComingSoon() {
    return (
        <>
            <PageHeader title="Page not found" />
            <Empty title="This dashboard link is unavailable" hint="Choose a page from the navigation." />
        </>
    );
}
