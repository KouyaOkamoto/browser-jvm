import java.text.NumberFormat;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.Currency;
import java.util.Locale;

/** JDKのディレクトリのファイルと、環境変数と、システムのタイムゾーンを読む */
public class JdkFiles {
    public static void main(String[] args) throws Exception {
        System.out.println(NumberFormat.getCurrencyInstance(Locale.JAPAN).format(1234567) + " " + Currency.getInstance("EUR").getSymbol(Locale.FRANCE));
        System.out.println(ZonedDateTime.of(2027, 7, 1, 12, 0, 0, 0, ZoneId.of("America/New_York")).withZoneSameInstant(ZoneId.of("Asia/Tokyo")));
        System.out.println(ZoneId.systemDefault() + " " + new java.util.Date(0));
        System.out.println(new java.sql.SQLException("理由", "状態", 3).getSQLState());
        System.out.println(System.getenv("NO_SUCH_VARIABLE") + " " + System.getenv().containsKey("NO_SUCH_VARIABLE"));
        try {
            System.getenv().put("a", "b");
        } catch (UnsupportedOperationException e) {
            System.out.println(e);
        }
        byte[] random = new byte[16];
        new java.security.SecureRandom().nextBytes(random);
        System.out.println(java.util.Arrays.equals(random, new byte[16]) + " " + java.util.UUID.randomUUID().version());
    }
}
